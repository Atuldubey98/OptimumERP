import {
  Box,
  Button,
  Flex,
  HStack,
  Icon,
  Text,
  useColorModeValue,
  VStack,
} from "@chakra-ui/react";
import { FiAlertCircle, FiRefreshCw } from "react-icons/fi";

const ChatErrorBanner = ({ error, onReset }) => {
  const bg = useColorModeValue("red.50", "whiteAlpha.100");
  const borderColor = useColorModeValue("red.200", "red.400");
  const titleColor = useColorModeValue("red.700", "red.300");
  const textColor = useColorModeValue("red.600", "red.200");
  const codeBg = useColorModeValue("white", "blackAlpha.400");
  const codeBorder = useColorModeValue("red.100", "whiteAlpha.200");

  return (
    <Box
      p={3}
      bg={bg}
      borderWidth="1px"
      borderColor={borderColor}
      borderRadius="xl"
    >
      <VStack align="stretch" spacing={2.5}>
        <HStack spacing={2} align="flex-start">
          <Icon as={FiAlertCircle} color={titleColor} boxSize={4} mt="2px" flexShrink={0} />
          <Box flex={1} minW={0}>
            <Text fontSize="xs" fontWeight="700" color={titleColor}>
              An error occurred — this chat is blocked
            </Text>
            <Text fontSize="11px" color={textColor} mt={0.5}>
              Reset the conversation to continue chatting.
            </Text>
          </Box>
        </HStack>

        <Box
          p={2}
          bg={codeBg}
          borderWidth="1px"
          borderColor={codeBorder}
          borderRadius="md"
          maxH="140px"
          overflowY="auto"
        >
          <Text
            fontSize="11px"
            fontFamily="mono"
            color={titleColor}
            whiteSpace="pre-wrap"
            wordBreak="break-word"
            userSelect="text"
          >
            {error}
          </Text>
        </Box>

        {onReset && (
          <Flex justify="flex-end">
            <Button
              size="xs"
              colorScheme="red"
              variant="outline"
              leftIcon={<FiRefreshCw size={12} />}
              onClick={onReset}
            >
              Reset Chat
            </Button>
          </Flex>
        )}
      </VStack>
    </Box>
  );
};

export default ChatErrorBanner;
